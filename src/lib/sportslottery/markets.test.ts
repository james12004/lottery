import { describe, expect, it } from 'vitest';
import {
  SPREAD_STD_DEV,
  SPREAD_STD_DEV_FROM_BIVARIATE,
  TOTAL_STD_DEV,
  TOTAL_STD_DEV_FROM_BIVARIATE,
} from './params';
import {
  intervalProb,
  marginBandId12,
  marginBandId3,
  marginBandId6,
  marginBands12,
  marginBands3,
  marginBands6,
  marginBands7,
  oddEvenProbs,
  spreadOutcomeProbs,
  totalOutcomeProbs,
} from './markets';

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe('讓分過盤機率', () => {
  it('半分盤：主客過盤機率相加為 1，走盤為 0', () => {
    const r = spreadOutcomeProbs(5, 3.5);
    expect(r.homeCover + r.awayCover).toBeCloseTo(1, 10);
    expect(r.push).toBe(0);
    // 預測讓分 5 > 盤口 3.5，主隊過盤機率應大於 50%
    expect(r.homeCover).toBeGreaterThan(0.5);
  });

  it('整數盤：主客過盤＋走盤相加為 1，走盤機率大於 0', () => {
    const r = spreadOutcomeProbs(0, 0);
    expect(r.homeCover + r.awayCover + r.push).toBeCloseTo(1, 10);
    expect(r.push).toBeGreaterThan(0);
    // 預測讓分 0、盤口 0：主隊過盤 = 1 − Φ(0.5/14.51) ≈ 0.486
    expect(r.homeCover).toBeCloseTo(0.486, 2);
    // 走盤 ≈ Φ(0.5/14.51) − Φ(−0.5/14.51) ≈ 0.0276
    expect(r.push).toBeCloseTo(0.0276, 3);
  });

  it('預測讓分越大，主隊過盤機率越高', () => {
    const low = spreadOutcomeProbs(-5, 3.5).homeCover;
    const high = spreadOutcomeProbs(10, 3.5).homeCover;
    expect(high).toBeGreaterThan(low);
  });
});

describe('大小機率', () => {
  it('半分線：大＋小為 1，走盤為 0', () => {
    const r = totalOutcomeProbs(230, 208.5);
    expect(r.over + r.under).toBeCloseTo(1, 10);
    expect(r.push).toBe(0);
    expect(r.over).toBeGreaterThan(0.5);
  });

  it('整數線：大＋小＋走盤為 1', () => {
    const r = totalOutcomeProbs(230, 230);
    expect(r.over + r.under + r.push).toBeCloseTo(1, 10);
    expect(r.push).toBeGreaterThan(0);
    expect(r.over).toBeCloseTo(r.under, 2);
  });
});

describe('單雙', () => {
  it('單雙各約 50%，沒有優勢', () => {
    const { odd, even } = oddEvenProbs();
    expect(odd).toBe(0.5);
    expect(even).toBe(0.5);
  });
});

describe('勝分差區間', () => {
  it('12 選項機率總和為 1', () => {
    for (const spread of [-10, 0, 3.5, 12]) {
      expect(sum(marginBands12(spread).map((b) => b.prob))).toBeCloseTo(1, 8);
    }
  });

  it('6 選項與 3 選項機率總和為 1', () => {
    for (const spread of [-5, 0, 8]) {
      expect(sum(marginBands6(spread).map((b) => b.prob))).toBeCloseTo(1, 8);
      expect(sum(marginBands3(spread).map((b) => b.prob))).toBeCloseTo(1, 8);
    }
  });

  it('7 選項（分差絕對值）機率總和為 1', () => {
    for (const spread of [-5, 0, 8]) {
      expect(sum(marginBands7(spread).map((b) => b.prob))).toBeCloseTo(1, 8);
    }
  });

  it('預測讓分 0 時，主 1–5 分區間約 13.4%', () => {
    // Φ(5.5/14.51) − Φ(0.5/14.51) ≈ 0.6477 − 0.5138 = 0.1339
    expect(intervalProb(0, 0.5, 5.5)).toBeCloseTo(0.1339, 3);
  });

  it('預測讓分越大，主隊大勝區間機率越高', () => {
    const small = marginBands12(0).find((b) => b.id === 'home-26-plus')?.prob ?? 0;
    const big = marginBands12(15).find((b) => b.id === 'home-26-plus')?.prob ?? 0;
    expect(big).toBeGreaterThan(small);
  });

  it('實際分差落點查詢正確', () => {
    expect(marginBandId12(3)).toBe('home-1-5');
    expect(marginBandId12(10)).toBe('home-6-10');
    expect(marginBandId12(26)).toBe('home-26-plus');
    expect(marginBandId12(-7)).toBe('away-6-10');
    expect(marginBandId12(-30)).toBe('away-26-plus');
    expect(marginBandId6(11)).toBe('home-10-plus');
    expect(marginBandId6(-3)).toBe('away-1-5');
    expect(marginBandId3(6)).toBe('home-6-plus');
    expect(marginBandId3(5)).toBe('other');
    expect(marginBandId3(-6)).toBe('away-6-plus');
  });
});

describe('實測參數內部一致性', () => {
  it('二元模型推回的分差標準差等於實測 14.51', () => {
    expect(SPREAD_STD_DEV_FROM_BIVARIATE).toBeCloseTo(SPREAD_STD_DEV, 1);
  });

  it('二元模型推回的總分標準差等於實測 19.13', () => {
    expect(TOTAL_STD_DEV_FROM_BIVARIATE).toBeCloseTo(TOTAL_STD_DEV, 1);
  });
});
