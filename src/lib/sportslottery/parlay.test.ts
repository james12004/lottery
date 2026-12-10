import { describe, expect, it } from 'vitest';
import {
  PARLAY_MAX_LEGS,
  addLeg,
  combineLegs,
  makeLegId,
  removeLeg,
  type ParlayLeg,
} from './parlay';

function leg(overrides: Partial<ParlayLeg> = {}): ParlayLeg {
  return {
    id: makeLegId(),
    gameKey: 'game-1@2026-12-11',
    date: '2026-12-11',
    awayTeamId: 'NYK',
    homeTeamId: 'CHA',
    marketLabel: '不讓分',
    optionLabel: '客隊勝',
    modelProb: 0.6,
    odds: 1.75,
    ...overrides,
  };
}

describe('過關加注規則', () => {
  it('同一場比賽只能選一注', () => {
    const first = leg();
    const r = addLeg([first], leg({ id: makeLegId(), optionLabel: '大小 大分' }));
    expect(r.legs).toHaveLength(1);
    expect(r.error).toMatch('同一場比賽只能選一注');
  });

  it('不同場可以加，最多 12 注', () => {
    let legs: ParlayLeg[] = [];
    for (let i = 0; i < PARLAY_MAX_LEGS; i++) {
      const r = addLeg(legs, leg({ gameKey: `game-${i}@2026-12-11` }));
      expect(r.error).toBeUndefined();
      legs = r.legs;
    }
    expect(legs).toHaveLength(12);
    const over = addLeg(legs, leg({ gameKey: 'game-99@2026-12-11' }));
    expect(over.legs).toHaveLength(12);
    expect(over.error).toMatch('最多 12 場');
  });

  it('可以移除一注', () => {
    const a = leg({ gameKey: 'game-a@2026-12-11' });
    const b = leg({ gameKey: 'game-b@2026-12-11' });
    expect(removeLeg([a, b], a.id)).toEqual([b]);
  });
});

describe('過關組合計算', () => {
  it('未滿 2 注不算組合', () => {
    const s = combineLegs([leg()]);
    expect(s.combinedProb).toBeNull();
    expect(s.combinedOdds).toBeNull();
    expect(s.expectedValue).toBeNull();
  });

  it('組合機率＝相乘、組合賠率＝相乘、期望值＝賠率×機率−1', () => {
    const legs = [
      leg({ gameKey: 'game-a@2026-12-11', modelProb: 0.6, odds: 1.75 }),
      leg({ gameKey: 'game-b@2026-12-11', modelProb: 0.5, odds: 2.0 }),
    ];
    const s = combineLegs(legs);
    expect(s.combinedProb).toBeCloseTo(0.3, 10);
    expect(s.combinedOdds).toBeCloseTo(3.5, 10);
    expect(s.expectedValue).toBeCloseTo(3.5 * 0.3 - 1, 10);
    expect(s.combinedImpliedProb).toBeCloseTo(1 / 3.5, 10);
  });

  it('任一注沒填賠率時，組合賠率與期望值為 null，但組合機率照算', () => {
    const legs = [
      leg({ gameKey: 'game-a@2026-12-11', modelProb: 0.6, odds: 1.75 }),
      leg({ gameKey: 'game-b@2026-12-11', modelProb: 0.5, odds: undefined }),
    ];
    const s = combineLegs(legs);
    expect(s.combinedProb).toBeCloseTo(0.3, 10);
    expect(s.combinedOdds).toBeNull();
    expect(s.expectedValue).toBeNull();
  });
});
