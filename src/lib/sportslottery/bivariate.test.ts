import { describe, expect, it } from 'vitest';
import {
  analyticTotalOverProb,
  analyticWinProb,
  bivariateParamsFromAnalysis,
  monteCarloMarkets,
  mulberry32,
  sampleBivariate,
} from './bivariate';

describe('確定性亂數', () => {
  it('同一種子產生同一序列', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    for (let i = 0; i < 10; i++) {
      expect(a()).toBe(b());
    }
  });

  it('不同種子產生不同序列', () => {
    const a = mulberry32(1)();
    const b = mulberry32(2)();
    expect(a).not.toBe(b);
  });
});

describe('二元常態抽樣', () => {
  it('抽樣平均與標準差接近參數（大樣本）', () => {
    const params = bivariateParamsFromAnalysis(5, 230);
    const rng = mulberry32(7);
    let sumH = 0;
    let sumA = 0;
    let sumH2 = 0;
    let sumA2 = 0;
    let sumHA = 0;
    const n = 20000;
    for (let i = 0; i < n; i++) {
      const { home, away } = sampleBivariate(params, rng);
      sumH += home;
      sumA += away;
      sumH2 += home * home;
      sumA2 += away * away;
      sumHA += home * away;
    }
    const meanH = sumH / n;
    const meanA = sumA / n;
    const varH = sumH2 / n - meanH * meanH;
    const varA = sumA2 / n - meanA * meanA;
    const cov = sumHA / n - meanH * meanA;
    expect(meanH).toBeCloseTo(117.5, 0);
    expect(meanA).toBeCloseTo(112.5, 0);
    expect(Math.sqrt(varH)).toBeCloseTo(12.02, 0);
    expect(Math.sqrt(varA)).toBeCloseTo(12.0, 0);
    expect(cov / Math.sqrt(varH * varA)).toBeCloseTo(0.27, 1);
  });
});

describe('蒙地卡羅 vs 解析解', () => {
  it('主隊勝率與總分大分機率和解析解一致（10 萬次抽樣，誤差 < 0.5pp）', () => {
    const params = bivariateParamsFromAnalysis(5, 230);
    const mc = monteCarloMarkets(params, {
      totalLine: 228.5,
      samples: 100000,
      seed: 12345,
    });
    expect(mc.homeWin).toBeCloseTo(analyticWinProb(params), 2);
    expect(mc.totalOver).toBeCloseTo(analyticTotalOverProb(params, 228.5), 2);
    expect(Math.abs((mc.homeWin as number) - analyticWinProb(params))).toBeLessThan(0.005);
    expect(Math.abs((mc.totalOver as number) - analyticTotalOverProb(params, 228.5))).toBeLessThan(0.005);
  });

  it('聯合機率內部一致：勝＋大與勝＋小相加等於勝率', () => {
    const params = bivariateParamsFromAnalysis(3, 225);
    const mc = monteCarloMarkets(params, {
      spreadLine: 2.5,
      totalLine: 220.5,
      samples: 100000,
      seed: 99,
    });
    expect((mc.winAndOver as number) + (mc.winAndUnder as number)).toBeCloseTo(
      mc.homeWin,
      2
    );
    expect((mc.coverAndOver as number) + (mc.coverAndUnder as number)).toBeCloseTo(
      mc.homeCover as number,
      2
    );
    expect(
      (mc.winAndOver as number) +
        (mc.winAndUnder as number) +
        (mc.loseAndOver as number) +
        (mc.loseAndUnder as number)
    ).toBeCloseTo(1, 2);
  });

  it('聯合機率落在 Fréchet 上下界內', () => {
    const params = bivariateParamsFromAnalysis(-2, 215);
    const mc = monteCarloMarkets(params, { totalLine: 210.5, samples: 50000, seed: 5 });
    const pWin = mc.homeWin;
    const pOver = mc.totalOver as number;
    const joint = mc.winAndOver as number;
    expect(joint).toBeLessThanOrEqual(Math.min(pWin, pOver) + 0.01);
    expect(joint).toBeGreaterThanOrEqual(Math.max(0, pWin + pOver - 1) - 0.01);
  });

  it('預設 20000 次抽樣的最大標準誤約 0.35pp', () => {
    const params = bivariateParamsFromAnalysis(0, 220);
    const mc = monteCarloMarkets(params, {});
    expect(mc.samples).toBe(20000);
    expect(mc.maxStdErr).toBeCloseTo(Math.sqrt(0.25 / 20000), 6);
  });

  it('同一種子重算結果相同', () => {
    const params = bivariateParamsFromAnalysis(4, 228);
    const a = monteCarloMarkets(params, { totalLine: 225.5, seed: 777 });
    const b = monteCarloMarkets(params, { totalLine: 225.5, seed: 777 });
    expect(a).toEqual(b);
  });
});
