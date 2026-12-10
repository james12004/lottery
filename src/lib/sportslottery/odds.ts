// 賠率相關的純函式：隱含機率、edge、期望值。
// 賠率一律是台灣運彩的十進制賠率（例如 1.75），不含本金分開計價的問題：
// 下注 100，中了拿回 100 × 賠率（含本金）。

/** 賠率是否有效：有限數字且大於 1。 */
export function isValidOdds(odds: unknown): odds is number {
  return typeof odds === 'number' && Number.isFinite(odds) && odds > 1;
}

/** 隱含機率 = 1 / 賠率。賠率 1.75 → 隱含機率 57.1%。 */
export function impliedProb(odds: number): number {
  return 1 / odds;
}

/**
 * edge = 模型機率 − 隱含機率。
 * 正值代表模型認為這個選項被低估（期望值為正的必要條件），
 * 但因為台彩抽水高，edge 為正不代表真的能賺錢——還要看期望值。
 */
export function edge(modelProb: number, odds: number): number {
  return modelProb - impliedProb(odds);
}

/**
 * 每下注 1 元的期望值（不含本金回收的重複計算）：
 *   EV = P(贏) × 賠率 + P(走盤) × 1 − 1
 * 贏了拿回 賠率（含本金），走盤拿回本金 1，輸了拿回 0。
 * 沒有走盤時就是 P(贏) × 賠率 − 1。
 * 例如模型機率 60%、賠率 1.75：EV = 0.6 × 1.75 − 1 = +0.05（每 1 元賺 0.05）。
 */
export function expectedValue(
  modelProb: number,
  odds: number,
  pushProb = 0
): number {
  return modelProb * odds + pushProb - 1;
}

/**
 * 台彩賠率通常隱含抽水：同一玩法的兩個選項隱含機率加總會超過 100%，
 * 超過的部分就是莊家抽水。例如不讓分主 1.40（71.4%）＋客 2.20（45.5%）
 * = 116.9%，代表抽水約 16.9 個百分點。
 * 回傳兩個選項隱含機率的總和（1.169 這個形式），供 UI 顯示抽水。
 */
export function impliedProbSum(oddsA: number, oddsB: number): number {
  return impliedProb(oddsA) + impliedProb(oddsB);
}
