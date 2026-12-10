// 台灣運彩機率模組的實測參數。
//
// 來源：backend/estimate_sportslottery_params.py，對 PR #4 的三季歷史特徵
// 資料集（2024-25 1230 場＋2025-26 1230 場＋2026-27 至 12/6 336 場，
// 共 2796 場）重算前端公式的預測讓分／預測總分，再量殘差而得。
// 執行：python backend/estimate_sportslottery_params.py
// 完整校準表見 backend/SPORTSLOTTERY_VALIDATION_REPORT.md。
//
// 重要：這組標準差是「分差／總分殘差」的實測值，只用在運彩玩法機率
// （勝分差、讓分、大小、二元得分模型）。主隊勝率本身仍用訓練權重
// 的 gameStdDev（11.5）走 probit 公式，不動。

/**
 * 分差殘差標準差（實際分差 − 預測讓分）：全部三季 14.51 分
 * （訓練集 14.56，測試集 14.15）。
 *
 * 前端權重的 gameStdDev 是 11.5，但那是勝率 probit 的尺度參數，
 * 不是分差殘差的真實標準差。用 11.5 算勝分差會系統性高估小分差
 * 區間（主 1–5 分：預測 16.2% vs 實際 12.5%）、低估大勝區間
 * （主 26+：預測 2.9% vs 實際 6.3%）；勝分差 12 選項的平均絕對
 * 誤差是 1.51 個百分點。改用實測 14.51 後，誤差降到 0.54 個百分點
 *（訓練集 0.51、測試集 1.21）。
 */
export const SPREAD_STD_DEV = 14.51;

/**
 * 總分殘差標準差（實際總分 − 預測總分）：全部三季 19.13 分
 * （訓練集 19.19，測試集 18.77）。
 *
 * 註：CSV 只存 Net Rating 與節奏，沒有分開的 ORTG/DRTG，所以這裡
 * 的預測總分是用「當季聯盟平均 ORTG × 節奏」近似的，會比前端
 * 真實預測總分的殘差略大一點——偏保守（機率往 50% 靠）。
 * 當季聯盟平均 ORTG（由實際總分反推）：2024-25=112.8、
 * 2025-26=114.0、2026-27=111.2。
 */
export const TOTAL_STD_DEV = 19.13;

/** 主隊得分殘差標準差：全部三季 12.02 分。 */
export const HOME_SCORE_STD_DEV = 12.02;

/** 客隊得分殘差標準差：全部三季 12.0 分。 */
export const AWAY_SCORE_STD_DEV = 12.0;

/**
 * 主客隊得分殘差的相關係數：全部三季 +0.27
 * （訓練集 +0.269，測試集 +0.275）。
 * 正相關代表兩隊得分會一起高或一起低（節奏／手感日），
 * 所以分差的變異比總分的變異小。
 */
export const SCORE_CORRELATION = 0.27;

/** 內部一致性檢查：sqrt(σ_h² + σ_a² − 2ρσ_hσ_a) 應等於分差殘差標準差。 */
export const SPREAD_STD_DEV_FROM_BIVARIATE = Math.sqrt(
  HOME_SCORE_STD_DEV ** 2 +
    AWAY_SCORE_STD_DEV ** 2 -
    2 * SCORE_CORRELATION * HOME_SCORE_STD_DEV * AWAY_SCORE_STD_DEV
);

/** 內部一致性檢查：sqrt(σ_h² + σ_a² + 2ρσ_hσ_a) 應等於總分殘差標準差。 */
export const TOTAL_STD_DEV_FROM_BIVARIATE = Math.sqrt(
  HOME_SCORE_STD_DEV ** 2 +
    AWAY_SCORE_STD_DEV ** 2 +
    2 * SCORE_CORRELATION * HOME_SCORE_STD_DEV * AWAY_SCORE_STD_DEV
);
