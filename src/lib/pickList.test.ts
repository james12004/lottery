import { describe, expect, it } from 'vitest';
import { buildPickList, type PickListPrediction } from './pickList';
import type { GameStatusState, LiveNBAGame } from '../services/espnApi';

function fakeGame(
  id: string,
  statusState: GameStatusState,
  date: string
): LiveNBAGame {
  return {
    id,
    shortName: id,
    date,
    dateKey: '20261212',
    statusState,
    statusDetail: '',
    period: 0,
    displayClock: '12:00',
    minutesRemaining: 48,
    neutralSite: false,
    home: { teamId: 'BOS', espnAbbr: 'BOS', displayName: '波士頓塞爾提克', score: 0, record: '' },
    away: { teamId: 'LAL', espnAbbr: 'LAL', displayName: '洛杉磯湖人', score: 0, record: '' },
  };
}

function pred(homeWinProb: number, projectedSpread: number): PickListPrediction {
  return {
    homeWinProb,
    awayWinProb: 1 - homeWinProb,
    projectedSpread,
    projectedTotal: 228.4,
  };
}

describe('今日清單排序', () => {
  it('還沒開打的照把握程度由高到低排，選主隊或客隊都算', () => {
    const games = [
      fakeGame('close', 'pre', '2026-12-12T00:00:00Z'),
      fakeGame('home-fav', 'pre', '2026-12-12T01:00:00Z'),
      fakeGame('away-fav', 'pre', '2026-12-12T02:00:00Z'),
    ];
    const { upcoming, started } = buildPickList(games, {
      close: pred(0.54, 1.2),
      'home-fav': pred(0.72, 6.8),
      'away-fav': pred(0.32, -5.1),
    });

    expect(started).toHaveLength(0);
    expect(upcoming.map((r) => r.game.id)).toEqual(['home-fav', 'away-fav', 'close']);
    expect(upcoming[0].pickSide).toBe('home');
    expect(upcoming[0].pickProb).toBeCloseTo(0.72);
    expect(upcoming[0].predictedMargin).toBeCloseTo(6.8);
    // 客隊被看好：選客隊，預測贏幾分是正數。
    expect(upcoming[1].pickSide).toBe('away');
    expect(upcoming[1].pickProb).toBeCloseTo(0.68);
    expect(upcoming[1].predictedMargin).toBeCloseTo(5.1);
    expect(upcoming[1].projectedTotal).toBeCloseTo(228.4);
  });

  it('已開打與已結束沉到底部，不混進還沒開打的清單', () => {
    const games = [
      fakeGame('final', 'post', '2026-12-11T00:00:00Z'),
      fakeGame('upcoming', 'pre', '2026-12-12T00:00:00Z'),
      fakeGame('live', 'in', '2026-12-11T02:00:00Z'),
    ];
    const { upcoming, started } = buildPickList(games, {
      final: pred(0.9, 15),
      upcoming: pred(0.55, 1.5),
      live: pred(0.8, 10),
    });

    // 就算已結束那場把握程度最高，也不會排到最上面。
    expect(upcoming.map((r) => r.game.id)).toEqual(['upcoming']);
    expect(started.map((r) => r.game.id)).toEqual(['live', 'final']);
  });

  it('把握程度相同時，開打時間早的在前面；沒有預測的比賽不列', () => {
    const games = [
      fakeGame('late', 'pre', '2026-12-12T03:00:00Z'),
      fakeGame('early', 'pre', '2026-12-12T00:00:00Z'),
      fakeGame('no-pred', 'pre', '2026-12-12T01:00:00Z'),
    ];
    const { upcoming } = buildPickList(games, {
      late: pred(0.6, 3),
      early: pred(0.4, -3),
    });

    expect(upcoming.map((r) => r.game.id)).toEqual(['early', 'late']);
  });
});
