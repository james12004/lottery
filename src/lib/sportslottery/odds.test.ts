import { describe, expect, it } from 'vitest';
import {
  edge,
  expectedValue,
  impliedProb,
  impliedProbSum,
  isValidOdds,
} from './odds';

describe('賠率工具', () => {
  it('隱含機率 = 1 / 賠率', () => {
    expect(impliedProb(2.0)).toBeCloseTo(0.5, 10);
    expect(impliedProb(1.4)).toBeCloseTo(1 / 1.4, 10);
    expect(impliedProb(1.75)).toBeCloseTo(0.5714, 4);
  });

  it('edge = 模型機率 − 隱含機率', () => {
    // 模型 60%、賠率 1.75（隱含 57.1%）→ edge +2.9pp
    expect(edge(0.6, 1.75)).toBeCloseTo(0.6 - 1 / 1.75, 10);
    // 模型 50%、賠率 1.75 → edge 為負
    expect(edge(0.5, 1.75)).toBeLessThan(0);
  });

  it('期望值 = 模型機率 × 賠率 − 1（無走盤）', () => {
    expect(expectedValue(0.6, 1.75)).toBeCloseTo(0.05, 10);
    expect(expectedValue(0.5, 1.75)).toBeCloseTo(-0.125, 10);
  });

  it('期望值要把走盤退費算進去：EV = p×賠率 + p_push − 1', () => {
    // p=0.5、賠率 1.9、走盤機率 0.03 → 0.5×1.9 + 0.03 − 1 = −0.02
    expect(expectedValue(0.5, 1.9, 0.03)).toBeCloseTo(-0.02, 10);
  });

  it('兩個選項隱含機率加總超過 100% 就是抽水', () => {
    // 官網 12/11 尼克 @ 黃蜂不讓分：1.40 / 2.20
    expect(impliedProbSum(1.4, 2.2)).toBeCloseTo(1 / 1.4 + 1 / 2.2, 10);
    expect(impliedProbSum(1.4, 2.2)).toBeGreaterThan(1);
  });

  it('賠率有效性檢查', () => {
    expect(isValidOdds(1.75)).toBe(true);
    expect(isValidOdds(1.0)).toBe(false);
    expect(isValidOdds(0.9)).toBe(false);
    expect(isValidOdds(NaN)).toBe(false);
    expect(isValidOdds('1.75')).toBe(false);
    expect(isValidOdds(undefined)).toBe(false);
  });
});
