import { describe, expect, it } from 'vitest';
import { TEAM_BY_ID } from '../../data/teams';
import {
  applyCalibration,
  calculateInGameWinProb,
  calculatePreGameWinProb,
} from './situationalModel';
import { TRAINED_MODEL_WEIGHTS } from './trainedWeights';

describe('Situational Win Probability Engine', () => {
  it('returns 50% on a neutral site between identical teams', () => {
    const team = TEAM_BY_ID['BOS'];
    const result = calculatePreGameWinProb({
      homeTeam: team,
      awayTeam: team,
      isNeutralSite: true,
      enableFourFactors: true,
      enableMomentum: true,
    });

    expect(result.projectedSpread).toBeCloseTo(0, 5);
    expect(result.homeWinProb).toBeCloseTo(0.5, 4);
    expect(result.awayWinProb).toBeCloseTo(0.5, 4);
  });

  it('applies home court advantage, B2B fatigue, and injury adjustments in the right direction', () => {
    const bos = TEAM_BY_ID['BOS'];
    const base = calculatePreGameWinProb({
      homeTeam: bos,
      awayTeam: bos,
      isNeutralSite: false,
      homeRestStatus: 'normal',
      awayRestStatus: 'normal',
    });
    expect(base.homeWinProb).toBeGreaterThan(0.55);

    const fatiguedHome = calculatePreGameWinProb({
      homeTeam: bos,
      awayTeam: bos,
      isNeutralSite: false,
      homeRestStatus: 'b2b',
      awayRestStatus: 'rested_3plus',
      homeInjuryImpact: -4.5,
    });
    expect(fatiguedHome.projectedSpread).toBeLessThan(base.projectedSpread);
    expect(fatiguedHome.homeWinProb).toBeLessThan(base.homeWinProb);
  });

  it('uses the trained weights by default instead of the old hardcoded values', () => {
    // 訓練權重：主場 1.93（舊寫死值是 2.6）、netRatingWeight 0.575。
    expect(TRAINED_MODEL_WEIGHTS.homeCourtAdvantage).toBeCloseTo(1.93);
    expect(TRAINED_MODEL_WEIGHTS.netRatingWeight).toBeCloseTo(0.575);
    const bos = TEAM_BY_ID['BOS'];
    const result = calculatePreGameWinProb({
      homeTeam: bos,
      awayTeam: bos,
      isNeutralSite: false,
      homeRestStatus: 'normal',
      awayRestStatus: 'normal',
    });
    // 相同球隊、主場優勢 1.93 分：Φ(1.93 / 11.5) ≈ 0.567
    expect(result.projectedSpread).toBeCloseTo(1.93, 5);
    expect(result.homeWinProb).toBeCloseTo(0.567, 2);
    // 傳入覆寫權重時以覆寫為準。
    const overridden = calculatePreGameWinProb({
      homeTeam: bos,
      awayTeam: bos,
      isNeutralSite: false,
      weights: { homeCourtAdvantage: 5 },
    });
    expect(overridden.projectedSpread).toBeCloseTo(5, 5);
  });

  it('applies Platt calibration only when calibration parameters are given', () => {
    expect(applyCalibration(0.7, null)).toBeCloseTo(0.7);
    // a=0, b=1 時校準前後不變；b>1 時把機率往兩端推。
    expect(applyCalibration(0.7, { a: 0, b: 1 })).toBeCloseTo(0.7, 5);
    expect(applyCalibration(0.7, { a: 0, b: 2 })).toBeGreaterThan(0.7);
    expect(applyCalibration(0.3, { a: 0, b: 2 })).toBeLessThan(0.3);
    expect(applyCalibration(0.5, { a: 0, b: 2 })).toBeCloseTo(0.5, 5);
  });

  it('converges to 100% / 0% at the buzzer in live simulation', () => {
    const homeWin = calculateInGameWinProb({
      preGameSpread: 0,
      homeScore: 108,
      awayScore: 105,
      minutesRemaining: 0,
    });
    expect(homeWin.homeWinProb).toBe(1);

    const awayWin = calculateInGameWinProb({
      preGameSpread: 5,
      homeScore: 99,
      awayScore: 102,
      minutesRemaining: 0,
    });
    expect(awayWin.homeWinProb).toBe(0);
  });

  it('weights possession and detects clutch time accurately', () => {
    const withHomePoss = calculateInGameWinProb({
      preGameSpread: 0,
      homeScore: 100,
      awayScore: 100,
      minutesRemaining: 1.5,
      possession: 'home',
    });
    const withAwayPoss = calculateInGameWinProb({
      preGameSpread: 0,
      homeScore: 100,
      awayScore: 100,
      minutesRemaining: 1.5,
      possession: 'away',
    });

    expect(withHomePoss.isClutchTime).toBe(true);
    expect(withHomePoss.homeWinProb).toBeGreaterThan(0.5);
    expect(withAwayPoss.homeWinProb).toBeLessThan(0.5);
  });
});
