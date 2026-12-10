import { describe, expect, it } from 'vitest';
import { TEAM_BY_ID } from '../../data/teams';
import {
  calculateInGameWinProb,
  calculatePreGameWinProb,
} from './situationalModel';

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
