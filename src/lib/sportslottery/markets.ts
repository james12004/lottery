// 台灣運彩 NBA 玩法機率：不讓分、讓分、大小、單雙、勝分差、主隊／客隊大小。
// 複合玩法（聯合機率）需要二元得分模型的蒙地卡羅，見 bivariate.ts。
//
// 分差模型：實際分差（主隊得分 − 客隊得分）~ Normal(預測讓分, SPREAD_STD_DEV)。
// 注意這裡用的是實測分差殘差標準差 14.51 分，不是訓練權重的 gameStdDev 11.5
// （勝率 probit 的尺度）。校準證據見 backend/SPORTSLOTTERY_VALIDATION_REPORT.md：
// 用 11.5 算勝分差 12 選項的平均絕對誤差是 1.38 個百分點，改用實測 14.51
// 後降到 0.51 個百分點。主隊勝率本身仍用訓練權重 probit（11.5），不動。
//
// 分差是整數，所以所有「過盤／落點」機率都用連續性校正：
//   主隊贏 1–5 分 = P(0.5 < 分差 < 5.5)，主隊贏 26+ = P(分差 ≥ 25.5)，
//   整數盤走盤 = P(分差 = 盤口) ≈ Φ((盤口+0.5−讓分)/σ) − Φ((盤口−0.5−讓分)/σ)。
// 半分盤（例如 3.5）不可能走盤。
import { normalCDF } from '../probability/math';
import {
  AWAY_SCORE_STD_DEV,
  HOME_SCORE_STD_DEV,
  SPREAD_STD_DEV,
  TOTAL_STD_DEV,
} from './params';

/** 盤口是否為整數（可能走盤）；半分盤（3.5、208.5）不可能走盤。 */
export function isIntegerLine(line: number): boolean {
  return Math.abs(line - Math.round(line)) < 1e-9;
}

export interface SpreadOutcomeProbs {
  homeCover: number;
  awayCover: number;
  /** 整數盤才可能 > 0；半分盤為 0。 */
  push: number;
}

/**
 * 讓分過盤機率。line 是「主隊讓分數」（正數代表主隊讓分）：
 *   主隊過盤 = 實際分差 > line；客隊過盤 = 實際分差 < line；
 *   整數盤分差剛好等於 line 時走盤退費。
 * 例如 line=3.5、預測讓分 5：主隊過盤 = 1 − Φ((3.5−5)/14.51)。
 */
export function spreadOutcomeProbs(
  projectedSpread: number,
  line: number,
  sd: number = SPREAD_STD_DEV
): SpreadOutcomeProbs {
  if (isIntegerLine(line)) {
    const homeCover = 1 - normalCDF((line + 0.5 - projectedSpread) / sd);
    const awayCover = normalCDF((line - 0.5 - projectedSpread) / sd);
    return { homeCover, awayCover, push: 1 - homeCover - awayCover };
  }
  const homeCover = 1 - normalCDF((line - projectedSpread) / sd);
  return { homeCover, awayCover: 1 - homeCover, push: 0 };
}

export interface TotalOutcomeProbs {
  over: number;
  under: number;
  /** 整數總分線才可能 > 0；半分線為 0。 */
  push: number;
}

/**
 * 大小機率。line 是總分線：大分 = 實際總分 > line；小分 = 實際總分 < line；
 * 整數線剛好等於總分時走盤退費。
 */
export function totalOutcomeProbs(
  projectedTotal: number,
  line: number,
  sd: number = TOTAL_STD_DEV
): TotalOutcomeProbs {
  if (isIntegerLine(line)) {
    const over = 1 - normalCDF((line + 0.5 - projectedTotal) / sd);
    const under = normalCDF((line - 0.5 - projectedTotal) / sd);
    return { over, under, push: 1 - over - under };
  }
  const over = 1 - normalCDF((line - projectedTotal) / sd);
  return { over, under: 1 - over, push: 0 };
}

/**
 * 主隊／客隊大小：該隊得分的邊際分布是常態（μ，σ_隊），
 * 所以不用蒙地卡羅，直接用常態 CDF。μ 來自 (預測總分 ± 預測讓分)/2。
 */
export function teamTotalOutcomeProbs(
  projectedTeamScore: number,
  line: number,
  sd: number
): TotalOutcomeProbs {
  return totalOutcomeProbs(projectedTeamScore, line, sd);
}

/** 預測主隊得分 = (預測總分 + 預測讓分) / 2。 */
export function projectedHomeScore(projectedSpread: number, projectedTotal: number): number {
  return (projectedTotal + projectedSpread) / 2;
}

/** 預測客隊得分 = (預測總分 − 預測讓分) / 2。 */
export function projectedAwayScore(projectedSpread: number, projectedTotal: number): number {
  return (projectedTotal - projectedSpread) / 2;
}

export { AWAY_SCORE_STD_DEV, HOME_SCORE_STD_DEV };

/**
 * 單雙：總分是單數或雙數的機率。總分標準差約 19 分，分布在 1 分的
 * 區間內幾乎是平的，所以單雙各約 50%，模型沒有優勢。
 * 三季 2796 場實際總分單數比例是 50.54%，證實了這一點。
 */
export function oddEvenProbs(): { odd: number; even: number } {
  return { odd: 0.5, even: 0.5 };
}

// ---------------------------------------------------------------------------
// 勝分差
// ---------------------------------------------------------------------------

export type MarginBandSide = 'home' | 'away' | 'either';

export interface MarginBand {
  /** 穩定的 key，例如 home-1-5、away-26-plus、either-6-10。 */
  id: string;
  label: string;
  side: MarginBandSide;
  /** 區間下界（不含），null 表 −∞。例如主 1–5：lo=0.5。 */
  lo: number | null;
  /** 區間上界（不含），null 表 +∞。例如主 26+：hi=null、lo=25.5。 */
  hi: number | null;
  prob: number;
}

/** 區間機率：P(lo < 分差 < hi)，lo/hi 為 null 時取 ±∞。 */
export function intervalProb(
  projectedSpread: number,
  lo: number | null,
  hi: number | null,
  sd: number = SPREAD_STD_DEV
): number {
  if (lo === null) return normalCDF((hi as number - projectedSpread) / sd);
  if (hi === null) return 1 - normalCDF((lo - projectedSpread) / sd);
  return (
    normalCDF((hi - projectedSpread) / sd) - normalCDF((lo - projectedSpread) / sd)
  );
}

function band(
  id: string,
  label: string,
  side: MarginBandSide,
  lo: number | null,
  hi: number | null,
  projectedSpread: number,
  sd: number
): MarginBand {
  return { id, label, side, lo, hi, prob: intervalProb(projectedSpread, lo, hi, sd) };
}

/**
 * 正規化：主客 1–5 分兩檔之間漏了 (−0.5, 0.5)，也就是分差為 0（和局）
 * 的機率——NBA 全場含延長賽不可能和局，所以把這部分機率按比例
 * 分攤到各檔，讓 12/6/7 選項的機率總和為 1。3 選項的「其他」檔
 * 本來就包含 0，不需要正規化。
 */
function normalizeBands(bands: MarginBand[]): MarginBand[] {
  const total = bands.reduce((acc, b) => acc + b.prob, 0);
  if (total <= 0) return bands;
  return bands.map((b) => ({ ...b, prob: b.prob / total }));
}

const BAND_RANGES_12: { id: string; label: string; lo: number | null; hi: number | null }[] = [
  { id: '1-5', label: '1–5 分', lo: 0.5, hi: 5.5 },
  { id: '6-10', label: '6–10 分', lo: 5.5, hi: 10.5 },
  { id: '11-15', label: '11–15 分', lo: 10.5, hi: 15.5 },
  { id: '16-20', label: '16–20 分', lo: 15.5, hi: 20.5 },
  { id: '21-25', label: '21–25 分', lo: 20.5, hi: 25.5 },
  { id: '26-plus', label: '26 分以上', lo: 25.5, hi: null },
];

/** 勝分差 12 選項：主隊六檔＋客隊六檔（客隊區間取負分差對稱值）。 */
export function marginBands12(
  projectedSpread: number,
  sd: number = SPREAD_STD_DEV
): MarginBand[] {
  const out: MarginBand[] = [];
  for (const r of BAND_RANGES_12) {
    out.push(band(`home-${r.id}`, r.label, 'home', r.lo, r.hi, projectedSpread, sd));
  }
  for (const r of BAND_RANGES_12) {
    // 客隊贏 x–y 分 = 分差在 [−y, −x]：lo=−hi、hi=−lo（null 對調）。
    out.push(
      band(
        `away-${r.id}`,
        r.label,
        'away',
        r.hi === null ? null : -r.hi,
        r.lo === null ? null : -r.lo,
        projectedSpread,
        sd
      )
    );
  }
  return normalizeBands(out);
}

/** 勝分差 6 選項：主客各 1–5、6–10、>10 三檔。 */
export function marginBands6(
  projectedSpread: number,
  sd: number = SPREAD_STD_DEV
): MarginBand[] {
  const ranges = [
    { id: '1-5', label: '1–5 分', lo: 0.5, hi: 5.5 },
    { id: '6-10', label: '6–10 分', lo: 5.5, hi: 10.5 },
    { id: '10-plus', label: '11 分以上', lo: 10.5, hi: null },
  ];
  const out: MarginBand[] = [];
  for (const r of ranges) {
    out.push(band(`home-${r.id}`, r.label, 'home', r.lo, r.hi, projectedSpread, sd));
  }
  for (const r of ranges) {
    out.push(
      band(
        `away-${r.id}`,
        r.label,
        'away',
        r.hi === null ? null : -r.hi,
        r.lo === null ? null : -r.lo,
        projectedSpread,
        sd
      )
    );
  }
  return normalizeBands(out);
}

/** 勝分差 3 選項：主勝 6 分以上／其他（分差 ±5 內）／客勝 6 分以上。 */
export function marginBands3(
  projectedSpread: number,
  sd: number = SPREAD_STD_DEV
): MarginBand[] {
  return [
    band('home-6-plus', '主勝 6 分以上', 'home', 5.5, null, projectedSpread, sd),
    band('other', '其他（分差 5 分內）', 'either', -5.5, 5.5, projectedSpread, sd),
    band('away-6-plus', '客勝 6 分以上', 'away', null, -5.5, projectedSpread, sd),
  ];
}

/**
 * 勝分差 7 選項（季後賽版）：分差絕對值帶，不分主客——
 * 1–5、6–10、11–15、16–20、21–25、26–30、31 分以上。
 * 每檔機率 = 主隊該檔 + 客隊該檔。官網 12/11 當天沒有開這個版本，
 * 先算好放著，季後賽開了就能直接顯示。
 */
export function marginBands7(
  projectedSpread: number,
  sd: number = SPREAD_STD_DEV
): MarginBand[] {
  const ranges = [
    { id: '1-5', label: '1–5 分', lo: 0.5, hi: 5.5 },
    { id: '6-10', label: '6–10 分', lo: 5.5, hi: 10.5 },
    { id: '11-15', label: '11–15 分', lo: 10.5, hi: 15.5 },
    { id: '16-20', label: '16–20 分', lo: 15.5, hi: 20.5 },
    { id: '21-25', label: '21–25 分', lo: 20.5, hi: 25.5 },
    { id: '26-30', label: '26–30 分', lo: 25.5, hi: 30.5 },
    { id: '31-plus', label: '31 分以上', lo: 30.5, hi: null },
  ];
  return normalizeBands(
    ranges.map((r) => {
      const homeProb = intervalProb(projectedSpread, r.lo, r.hi, sd);
      const awayProb = intervalProb(
        projectedSpread,
        r.hi === null ? null : -r.hi,
        r.lo === null ? null : -r.lo,
        sd
      );
      return {
        id: `either-${r.id}`,
        label: r.label,
        side: 'either' as const,
        lo: r.lo,
        hi: r.hi,
        prob: homeProb + awayProb,
      };
    })
  );
}

/**
 * 實際分差落在哪個 12 選項區間（結算用）。分差為整數，0 分（和局）
 * 在全場含延長賽下不會發生，防呆回傳 other。
 */
export function marginBandId12(actualMargin: number): string {
  if (actualMargin > 0) {
    if (actualMargin <= 5) return 'home-1-5';
    if (actualMargin <= 10) return 'home-6-10';
    if (actualMargin <= 15) return 'home-11-15';
    if (actualMargin <= 20) return 'home-16-20';
    if (actualMargin <= 25) return 'home-21-25';
    return 'home-26-plus';
  }
  if (actualMargin < 0) {
    const m = -actualMargin;
    if (m <= 5) return 'away-1-5';
    if (m <= 10) return 'away-6-10';
    if (m <= 15) return 'away-11-15';
    if (m <= 20) return 'away-16-20';
    if (m <= 25) return 'away-21-25';
    return 'away-26-plus';
  }
  return 'other';
}

/** 實際分差落在哪個 6 選項區間（結算用）。 */
export function marginBandId6(actualMargin: number): string {
  if (actualMargin > 0) {
    if (actualMargin <= 5) return 'home-1-5';
    if (actualMargin <= 10) return 'home-6-10';
    return 'home-10-plus';
  }
  if (actualMargin < 0) {
    const m = -actualMargin;
    if (m <= 5) return 'away-1-5';
    if (m <= 10) return 'away-6-10';
    return 'away-10-plus';
  }
  return 'other';
}

/** 實際分差落在哪個 3 選項區間（結算用）。 */
export function marginBandId3(actualMargin: number): string {
  if (actualMargin > 5) return 'home-6-plus';
  if (actualMargin < -5) return 'away-6-plus';
  return 'other';
}
